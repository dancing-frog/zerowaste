import { SubscribeCommand } from "@aws-sdk/client-sns";
import { getSns } from "../lib/clients.mjs";
import { json, errorResponse } from "../lib/response.mjs";
import { parseJsonBody } from "../lib/request.mjs";

const EMAIL_REGEX =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const handler = async (event) => {
  const { data, error: bodyError } = parseJsonBody(event);
  if (bodyError) {
    return errorResponse(400, bodyError);
  }

  if (typeof data.email !== "string") {
    return errorResponse(
      400,
      "email is required and must be a valid email address"
    );
  }

  const email = data.email.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_REGEX.test(email)) {
    return errorResponse(400, "email must be a valid email address");
  }

  try {
    await getSns().send(
      new SubscribeCommand({
        TopicArn: process.env.ALERTS_TOPIC_ARN,
        Protocol: "email",
        Endpoint: email,
      })
    );

    return json(200, {
      subscribed: true,
      email,
      status: "pending_confirmation",
      message:
        "Check your inbox and click the AWS confirmation link to activate pickup alerts.",
    });
  } catch (err) {
    console.error(`Failed to subscribe ${email} to SNS alerts:`, err);
    return errorResponse(500, "Failed to subscribe email for alerts");
  }
};
