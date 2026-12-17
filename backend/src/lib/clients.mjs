import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { SNSClient } from "@aws-sdk/client-sns";
import { SFNClient } from "@aws-sdk/client-sfn";

let ddbClient;
let snsClient;
let sfnClient;

export function getDdb() {
  if (!ddbClient) {
    ddbClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  }
  return ddbClient;
}

export function getSns() {
  if (!snsClient) {
    snsClient = new SNSClient({});
  }
  return snsClient;
}

export function getSfn() {
  if (!sfnClient) {
    sfnClient = new SFNClient({});
  }
  return sfnClient;
}
