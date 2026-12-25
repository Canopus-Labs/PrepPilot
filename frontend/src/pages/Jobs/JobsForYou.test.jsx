import React, { StrictMode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import axios from "../../utils/axiosinstance";
import JobsForYou from "./JobsForYou";

vi.mock("../../utils/axiosinstance", () => ({ default: { get: vi.fn() } }));

it("shows the weekly pay label without rounding it to annual thousands", async () => {
  const job = { id: "12", title: "Engineer", salary_label: "Up to 1200 USD/week" };
  axios.get.mockResolvedValue({ data: {
    provider: "thejobsapi-sample", country: "us", sampleSize: 1, jobs: [job],
  } });
  render(<JobsForYou />);
  await screen.findByText("Up to 1200 USD/week");
});

it("labels the free sample and keeps it US-only", async () => {
  axios.get.mockResolvedValue({
    data: { provider: "thejobsapi-sample", country: "us", sampleSize: 250, jobs: [] },
  });
  render(<JobsForYou />);
  await screen.findByText(/sample of 250 US jobs/);
  const country = screen.getByLabelText("Country");
  expect(country.value).toBe("us");
  expect(country.disabled).toBe(true);
});

it("requests each account search once and preserves the title on country changes", async () => {
  axios.get.mockClear().mockResolvedValue({
    data: { provider: "thejobsapi", country: "us", jobs: [] },
  });
  render(<StrictMode><JobsForYou /></StrictMode>);
  await screen.findByText("Germany");
  expect(axios.get).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Engineer" } });
  fireEvent.change(screen.getByLabelText("Country"), { target: { value: "de" } });
  await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(2));
  expect(axios.get.mock.calls[1][1].params).toEqual({ role: "Engineer", country: "de" });
});

it("retries a failed sample load in the US before the sample size is known", async () => {
  const data = { provider: "thejobsapi-sample" };
  axios.get.mockClear().mockRejectedValueOnce({ response: { data } })
    .mockResolvedValueOnce({ data: { ...data, country: "us", sampleSize: 500, jobs: [] } });
  render(<JobsForYou />);
  await screen.findByText(/sample of US jobs/);
  expect(screen.getByLabelText("Country").disabled).toBe(true);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "engineer" } });
  fireEvent.click(screen.getByTitle("Refresh"));
  await screen.findByText(/sample of 500 US jobs/);
  expect(axios.get.mock.calls[1][1].params).toEqual({ role: "engineer", country: "us" });
});
