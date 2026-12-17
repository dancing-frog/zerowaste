export const handler = async () => {
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      status: "ok",
      service: "ZeroWaste API",
      region: process.env.AWS_REGION,
      table: process.env.TABLE_NAME
    })
  };
};