import { SNSClient, SubscribeCommand } from "@aws-sdk/client-sns";
import { json, errorResponse } from "../lib/response.mjs";

const sns = new SNSClient({});

const EMAIL_REGEX =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function parseEmail(event) {
  if (!event?.body) {
    return { error: "Request body is required" };
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { error: "Request body must be valid JSON" };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: "Request body must be a JSON object" };
  }

  if (typeof parsed.email !== "string") {
    return { error: "email is required and must be a valid email address" };
  }

  const email = parsed.email.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_REGEX.test(email)) {
    return { error: "email must be a valid email address" };
  }

  return { email };
}

export const handler = async (event) => {
  const { email, error: inputError } = parseEmail(event);
  if (inputError) {
    return errorResponse(400, inputError);
  }

  try {
    await sns.send(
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
