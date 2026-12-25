const mongoose = require("mongoose");

const JobCacheSchema = new mongoose.Schema({
  cacheKey: { type: String, required: true, unique: true },
  sampleSize: Number,
  jobs: [
    {
      id: String,
      title: String,
      company: String,
      location: String,
      salary_label: String,
      salary_min: Number,
      salary_max: Number,
      description: String,
      redirect_url: String,
      created: String,
    },
  ],
  fetchedAt: { type: Date, default: Date.now },
});

// Stale cache entries are purged automatically instead of accumulating forever.
JobCacheSchema.index({ fetchedAt: 1 }, { expireAfterSeconds: 86400 });

module.exports = mongoose.model("JobCache", JobCacheSchema);
