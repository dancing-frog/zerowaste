import { execFileSync } from "node:child_process";
import { getDemoUserPassword, getStackOutputs } from "./test-helpers.mjs";

const REGION = process.env.AWS_REGION || "ap-southeast-2";
const DEMO_PASSWORD = getDemoUserPassword();

const DEMO_USERS = [
  { username: "demo-host", email: "demo-host@zerowaste.local", group: "Hosts" },
  { username: "vol-priya", email: "vol-priya@zerowaste.local", group: "Volunteers" },
  { username: "vol-rohan", email: "vol-rohan@zerowaste.local", group: "Volunteers" },
  { username: "vol-aarav", email: "vol-aarav@zerowaste.local", group: "Volunteers" },
  { username: "vol-meera", email: "vol-meera@zerowaste.local", group: "Volunteers" },
];

function runAws(args) {
  return execFileSync("aws", [...args, "--region", REGION], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function seedUser(userPoolId, { username, email, group }) {
  const attrs = [
    `Name=email,Value=${email}`,
    "Name=email_verified,Value=true",
    `Name=custom:role,Value=${group}`,
  ];

  let status = "created";
  try {
    runAws([
      "cognito-idp", "admin-create-user",
      "--user-pool-id", userPoolId,
      "--username", username,
      "--message-action", "SUPPRESS",
      "--user-attributes", ...attrs,
    ]);
  } catch (err) {
    const stderr = String(err?.stderr || err?.message || "");
    if (!stderr.includes("UsernameExistsException")) throw err;
    status = "updated";
  }

  runAws([
    "cognito-idp", "admin-set-user-password",
    "--user-pool-id", userPoolId,
    "--username", username,
    "--password", DEMO_PASSWORD,
    "--permanent",
  ]);

  runAws([
    "cognito-idp", "admin-update-user-attributes",
    "--user-pool-id", userPoolId,
    "--username", username,
    "--user-attributes", ...attrs,
  ]);

  runAws([
    "cognito-idp", "admin-add-user-to-group",
    "--user-pool-id", userPoolId,
    "--username", username,
    "--group-name", group,
  ]);

  return status;
}

function main() {
  const outputs = getStackOutputs();
  const userPoolId = process.env.USER_POOL_ID?.trim() || outputs.UserPoolId;
  if (!userPoolId) {
    throw new Error("Could not resolve USER_POOL_ID from environment or CloudFormation stack outputs.");
  }

  console.log(`Seeding ${DEMO_USERS.length} Cognito demo accounts into ${userPoolId} (${REGION})...`);
  for (const user of DEMO_USERS) {
    const action = seedUser(userPoolId, user);
    console.log(`  [${action.toUpperCase()}] ${user.username} (${user.email}) -> group ${user.group}`);
  }
  console.log("Done.");
}

main();
