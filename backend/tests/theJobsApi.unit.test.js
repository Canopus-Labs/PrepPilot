import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const axios = require("axios");
const cache = require("../models/JobCache");
const controller = require.resolve("../controllers/jobController");

const posting = {
  id: 12,
  title: "Engineer",
  organization: "Acme",
  locations: [{ label: "Austin, TX" }],
  apply_url: "javascript:alert(1)",
  url: "https://example.org/jobs/12",
  salary: { min: 30, period: "HOUR", currency: "USD" },
};

beforeEach(() => {
  vi.stubEnv("THEJOBSAPI_KEY", "test-key");
  vi.stubEnv("JOBS_PROVIDER", "thejobsapi-sample");
  vi.spyOn(cache, "findOne").mockResolvedValue(null);
  vi.spyOn(cache, "findOneAndUpdate").mockResolvedValue(null);
  vi.spyOn(axios, "get").mockResolvedValue({
    data: { jobs: [posting], sample: { size: 250 } },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  delete require.cache[controller];
});

async function search(query = {}) {
  const res = { json: vi.fn(), status: vi.fn().mockReturnThis() };
  await require(controller).getJobs({ query, user: { _id: "1" } }, res);
  return res;
}

it("browses the US sample without credentials or a role", async () => {
  const res = await search();
  expect(axios.get).toHaveBeenCalledWith("https://api.thejobsapi.com/v1/demo/jobs",
    expect.objectContaining({ params: { limit: 10 }, headers: {} }));
  expect(cache.findOne).toHaveBeenCalledWith({ cacheKey: "thejobsapi-sample||us" });
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    sampleSize: 250,
    jobs: [expect.objectContaining({
      id: "12", company: "Acme", location: "Austin, TX",
      redirect_url: posting.url, salary_min: null,
    })],
  }));
});

it("keeps weekly ceilings separate from annual dollar amounts", async () => {
  const salary = { min: 0, max: 1200, period: "WEEK", currency: "USD" };
  axios.get.mockResolvedValueOnce({ data: { sample: { size: 2 }, jobs: [
    { ...posting, salary },
    { ...posting, id: 13, salary: { ...salary, period: "YEAR", max: 90000 } },
  ] } });
  const res = await search();
  expect(res.json.mock.calls[0][0].jobs).toMatchObject([
    { salary_label: "Up to 1200 USD/week", salary_min: null, salary_max: null },
    { salary_label: null, salary_min: null, salary_max: 90000 },
  ]);
});

it("rejects a non-US sample query before accessing the cache or provider", async () => {
  const res = await search({ country: "de" });
  expect(res.status).toHaveBeenCalledWith(400);
  expect(cache.findOne).not.toHaveBeenCalled();
  expect(axios.get).not.toHaveBeenCalled();
});

it("refreshes the sample after midnight UTC", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-24T00:01:00Z"));
    cache.findOne.mockResolvedValue({ fetchedAt: new Date("2026-12-23T23:59:00Z") });
    await search({ role: "Engineer" });
    expect(axios.get).toHaveBeenCalledWith(expect.any(String),
      expect.objectContaining({ params: { limit: 10, title: "engineer" } }));
  } finally {
    vi.useRealTimers();
  }
});

it("uses a separate cache and the server key for account searches", async () => {
  vi.stubEnv("JOBS_PROVIDER", "thejobsapi");
  await search({ role: "Engineer", country: "de" });
  expect(cache.findOne).toHaveBeenCalledWith({ cacheKey: "thejobsapi|engineer|de" });
  expect(axios.get).toHaveBeenCalledWith("https://api.thejobsapi.com/v1/jobs",
    expect.objectContaining({
      params: { title: "engineer", country: "DE", limit: 10 },
      headers: { Authorization: "Bearer test-key" },
      maxRedirects: 0,
    }));
});

it("does not serve cached jobs or switch providers without a server key", async () => {
  vi.stubEnv("JOBS_PROVIDER", "thejobsapi");
  vi.stubEnv("THEJOBSAPI_KEY", "");
  const res = await search({ role: "Engineer" });
  expect(res.status).toHaveBeenCalledWith(503);
  expect(cache.findOne).not.toHaveBeenCalled();
  expect(axios.get).not.toHaveBeenCalled();
});

it("identifies an invalid provider without contacting Adzuna", async () => {
  vi.stubEnv("JOBS_PROVIDER", "thejobsapi-smaple");
  const res = await search();
  expect(res.status).toHaveBeenCalledWith(503);
  expect(res.json).toHaveBeenCalledWith({ message: expect.stringContaining("JOBS_PROVIDER") });
  expect(axios.get).not.toHaveBeenCalled();
});
