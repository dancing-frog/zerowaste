import { json } from "../lib/response.mjs";

export const handler = async () =>
  json(200, {
    status: "ok",
    service: "ZeroWaste API",
    region: process.env.AWS_REGION,
    table: process.env.TABLE_NAME,
  });
