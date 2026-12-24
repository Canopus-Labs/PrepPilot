const axios = require("axios");
const Session = require("../models/Session");
const JobCache = require("../models/JobCache");

const { fetchFromTheJobsApi } = require("../utils/theJobsApi");
const PROVIDER = process.env.JOBS_PROVIDER || "adzuna";
const SAMPLE = PROVIDER === "thejobsapi-sample";
const USE_JOBS_API = SAMPLE || PROVIDER === "thejobsapi";
const INVALID_PROVIDER = !USE_JOBS_API && PROVIDER !== "adzuna";
const PROVIDER_ERROR = "Set JOBS_PROVIDER to adzuna, thejobsapi-sample or thejobsapi.";
const JOBS_API_COUNTRIES = SAMPLE ? ["us"] : ["us", "gb", "ca", "au", "de"];

const ADZUNA_APP_ID  = process.env.ADZUNA_APP_ID;
const ADZUNA_API_KEY = process.env.ADZUNA_API_KEY;
const ADZUNA_COUNTRY = process.env.ADZUNA_COUNTRY || "in";
const CACHE_TTL_MS   = 24 * 60 * 60 * 1000;

// Supported Adzuna ISO country codes
const ALLOWED_ADZUNA_COUNTRIES = [
  "at", "au", "be", "br", "ca", "ch", "de", "es", "fr", "gb",
  "in", "it", "mx", "nl", "nz", "pl", "ru", "sg", "us", "za",
];

// The Jobs feature is optional: without Adzuna credentials it stays dormant
// instead of crashing the server or spamming failed API calls.
const isAdzunaConfigured = () => Boolean(ADZUNA_APP_ID && ADZUNA_API_KEY);

// Bound the set of cache keys: role/country are client-controlled, so we trim,
// normalize, and whitelist them before they touch the JobCache collection.
const normalizeRole = (role) => {
  if (typeof role !== "string") return "";
  const trimmed = role.trim().toLowerCase();
  if (trimmed.length === 0 || trimmed.length > 64) return "";
  if (!/^[a-z0-9\s+#.,&()/'\-]*$/.test(trimmed)) return "";
  return trimmed;
};

const normalizeCountry = (country) => {
  if (typeof country !== "string") return ADZUNA_COUNTRY;
  const trimmed = country.trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(trimmed)) return ADZUNA_COUNTRY;
  return trimmed;
};

async function fetchFromAdzuna(role, country = ADZUNA_COUNTRY) {
  const url = `https://api.adzuna.com/v1/api/jobs/${country}/search/1`;
  const { data } = await axios.get(url, {
    params: {
      app_id:           ADZUNA_APP_ID,
      app_key:          ADZUNA_API_KEY,
      what:             role,
      results_per_page: 10,
    },
  });
  return (data.results || []).map((j) => ({
    id:           j.id,
    title:        j.title,
    company:      j.company?.display_name || "Unknown",
    location:     j.location?.display_name || "Remote",
    salary_min:   j.salary_min || null,
    salary_max:   j.salary_max ?? null,
    description:  j.description ?? "",
    redirect_url: j.redirect_url,
    created:      j.created,
  }));
}

exports.getJobs = async (req, res) => {
  try {
    if (INVALID_PROVIDER) return res.status(503).json({ message: PROVIDER_ERROR });
    if (USE_JOBS_API && !SAMPLE && !process.env.THEJOBSAPI_KEY?.trim()) {
      return res.status(503).json({ message: "The Jobs API is not configured." });
    }
    if (!USE_JOBS_API && !isAdzunaConfigured()) {
      return res.json({
        jobs: [],
        role: "",
        source: "disabled",
        message:
          "Job listings are not configured on this server. Set ADZUNA_APP_ID and ADZUNA_API_KEY to enable them.",
      });
    }

    // Browse the shared sample first. An exact session title may match nothing.
    const latestSession = SAMPLE || req.query.role
      ? null
      : await Session.findOne({ user: req.user._id })
          .sort({ createdAt: -1 })
          .select("role");
    const role = normalizeRole(req.query.role || latestSession?.role) ||
      (SAMPLE ? "" : "software engineer");
    const rawCountry = req.query.country || (USE_JOBS_API ? "us" : ADZUNA_COUNTRY);
    const country = USE_JOBS_API
      ? (typeof rawCountry === "string" ? rawCountry.trim().toLowerCase() : "")
      : normalizeCountry(rawCountry);
    const countries = USE_JOBS_API ? JOBS_API_COUNTRIES : ALLOWED_ADZUNA_COUNTRIES;
    if (!countries.includes(country)) {
      return res.status(400).json({
        message: `Unsupported country. Supported country codes are: ${countries.join(", ")}`,
      });
    }

    const prefix = USE_JOBS_API ? `${PROVIDER}|` : "";
    const cacheKey = `${prefix}${role}|${country}`;
    const cached = await JobCache.findOne({ cacheKey });
    const now = new Date();
    // The sample rotates at midnight UTC, not 24 hours after each request.
    const fresh = cached && (SAMPLE
      ? cached.fetchedAt.toISOString().slice(0, 10) === now.toISOString().slice(0, 10)
      : now - cached.fetchedAt < CACHE_TTL_MS);
    const info = { role, country, provider: PROVIDER };
    if (fresh) {
      return res.json({ ...info, jobs: cached.jobs, source: "cache", sampleSize: cached.sampleSize });
    }

    const { jobs, sampleSize } = USE_JOBS_API
      ? await fetchFromTheJobsApi(role, country, SAMPLE)
      : { jobs: await fetchFromAdzuna(role, country) };

    await JobCache.findOneAndUpdate(
      { cacheKey },
      { jobs, sampleSize, fetchedAt: now },
      { upsert: true, new: true }
    );

    return res.json({ ...info, jobs, sampleSize, source: "api" });
  } catch (err) {
    console.error("[Jobs] getJobs error:", err.message);
    res.status(500).json({ provider: PROVIDER, message: "Failed to fetch jobs" });
  }
};

exports.refreshJobCache = async () => {
  if (INVALID_PROVIDER) return console.error("[JobCron]", PROVIDER_ERROR);
  if (USE_JOBS_API || !isAdzunaConfigured()) return;
  try {
    const roles = await Session.distinct("role", {
      createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    });

    for (const role of roles) {
      const normalizedRole = normalizeRole(role);
      if (!normalizedRole) continue;
      const cacheKey = `${normalizedRole}|${ADZUNA_COUNTRY}`;
      const jobs = await fetchFromAdzuna(normalizedRole);
      await JobCache.findOneAndUpdate(
        { cacheKey },
        { jobs, fetchedAt: new Date() },
        { upsert: true, new: true }
      );

    }
  } catch (err) {
    console.error("[JobCron] Refresh failed:", err.message);
  }
};