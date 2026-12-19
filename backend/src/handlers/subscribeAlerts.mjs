import { SubscribeCommand } from "@aws-sdk/client-sns";
import { requireAuth } from "../lib/auth.mjs";
import { getSns } from "../lib/aws.mjs";
import { errorResponse, json, MAX_EMAIL_LEN, parseJsonBody } from "../lib/domain.mjs";

const EMAIL_REGEX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const handler = async (event) => {
  const authRes = requireAuth(event);
  if (!authRes.ok) return authRes.response;

  let data = {};
  if (event?.body) {
    const parsed = parseJsonBody(event);
    if (parsed.error) return errorResponse(400, parsed.error);
    data = parsed.data;
  }

  const rawEmail = data.email !== undefined ? data.email : authRes.auth.email;
  if (typeof rawEmail !== "string") return errorResponse(400, "email is required and must be a valid email address");
  const email = rawEmail.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL_LEN || !EMAIL_REGEX.test(email)) return errorResponse(400, "email must be a valid email address");
  try {
    await getSns().send(new SubscribeCommand({ TopicArn: process.env.ALERTS_TOPIC_ARN, Protocol: "email", Endpoint: email }));
    return json(200, { subscribed: true, email, status: "pending_confirmation", message: "Check your inbox and click the AWS confirmation link to activate pickup alerts." });
  } catch (err) { console.error(`Failed to subscribe ${email} to SNS alerts:`, err); return errorResponse(500, "Failed to subscribe email for alerts"); }
};
