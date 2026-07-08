import { ReceiveMessageCommand, SQSClient } from '@aws-sdk/client-sqs';

const region = process.env.AWS_REGION ?? 'eu-central-1';
const queueUrl = process.env.AWS_SQS_TELEMETRY_QUEUE_URL;
const pollIntervalMs = Number(process.env.WORKER_POLL_INTERVAL_MS ?? 5000);
const sqs = new SQSClient({ region });

async function pollOnce() {
  if (!queueUrl) {
    console.log('Worker running in mock mode. Set AWS_SQS_TELEMETRY_QUEUE_URL to consume SQS.');
    return;
  }

  const result = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: queueUrl,
      MaxNumberOfMessages: 10,
      WaitTimeSeconds: 10
    })
  );

  for (const message of result.Messages ?? []) {
    console.log('Received IoT message', message.MessageId, message.Body);
  }
}

async function main() {
  console.log(`Telemetry worker started in ${process.env.NODE_ENV ?? 'development'} mode.`);
  if (!queueUrl) {
    console.log('Worker running in mock mode. Set AWS_SQS_TELEMETRY_QUEUE_URL to consume SQS.');
    return;
  }

  await pollOnce();
  setInterval(() => {
    void pollOnce().catch((error) => {
      console.error('Worker poll failed', error);
    });
  }, pollIntervalMs);
}

void main();
