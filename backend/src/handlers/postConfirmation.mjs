import { AdminAddUserToGroupCommand } from "@aws-sdk/client-cognito-identity-provider";
import { ROLE_GROUPS } from "../lib/auth.mjs";
import { getCognito } from "../lib/aws.mjs";

const ALLOWED_ROLES = new Set([ROLE_GROUPS.HOSTS, ROLE_GROUPS.VOLUNTEERS]);

export const handler = async (event) => {
  if (!event?.userPoolId || !event?.userName) return event;
  if (event.triggerSource === "PostConfirmation_ConfirmForgotPassword") return event;

  const requestedRole = event.request?.userAttributes?.["custom:role"];
  const groupName = ALLOWED_ROLES.has(requestedRole) ? requestedRole : ROLE_GROUPS.VOLUNTEERS;

  try {
    await getCognito().send(
      new AdminAddUserToGroupCommand({
        UserPoolId: event.userPoolId,
        Username: event.userName,
        GroupName: groupName,
      })
    );
  } catch (err) {
    console.error(`Failed to assign user ${event.userName} to group ${groupName}:`, err?.message || err);
    throw err;
  }

  return event;
};
