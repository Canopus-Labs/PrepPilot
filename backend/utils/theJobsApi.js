const axios = require("axios");

const isWebUrl = (value) =>
  typeof value === "string" &&
  URL.canParse(value) &&
  ["http:", "https:"].includes(new URL(value).protocol);

async function fetchFromTheJobsApi(role, country, sample) {
  const params = { limit: 10 };
  if (role) params.title = role;
  if (!sample) params.country = country.toUpperCase();

  const { data } = await axios.get(
    sample
      ? "https://api.thejobsapi.com/v1/demo/jobs"
      : "https://api.thejobsapi.com/v1/jobs",
    {
      params,
      timeout: 10000,
      maxRedirects: 0,
      headers: sample
        ? {}
        : { Authorization: `Bearer ${process.env.THEJOBSAPI_KEY.trim()}` },
    }
  );
  if (!Array.isArray(data?.jobs) || (sample && !Number.isInteger(data.sample?.size))) {
    throw new Error("Invalid job listings response");
  }

  const jobs = [];
  for (const job of data.jobs) {
    const url = [job?.apply_url, job?.url].find(isWebUrl);
    if (!url || !job.title || job.id == null) continue;

    // The existing cards display dollar amounts in thousands.
    const pay = job.salary?.period === "YEAR" && job.salary.currency === "USD"
      ? job.salary
      : null;
    jobs.push({
      id: String(job.id),
      title: job.title,
      company: job.organization || "Unknown",
      location: job.locations?.[0]?.label || (job.remote ? "Remote" : job.country),
      salary_min: pay?.min ?? null,
      salary_max: pay?.max ?? null,
      description: (job.description_text || "").slice(0, 500),
      redirect_url: url,
      created: job.posted_at || job.first_seen_at,
    });
  }
  return { jobs, sampleSize: sample ? data.sample.size : undefined };
}

module.exports = { fetchFromTheJobsApi };
