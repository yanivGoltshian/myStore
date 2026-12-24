import { app } from "@azure/functions";
import { countActivity, getAnalytics } from "../lib/analytics.mjs";

app.http("analytics", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "analytics",
  handler: getAnalytics,
});

app.http("analytics-count", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "analytics-count",
  handler: countActivity,
});
