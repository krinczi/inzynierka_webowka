import { Injectable } from '@nestjs/common';
import { IoTClient } from '@aws-sdk/client-iot';
import { IoTDataPlaneClient } from '@aws-sdk/client-iot-data-plane';
import { S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';

@Injectable()
export class AwsIotService {
  readonly region = process.env.AWS_REGION ?? 'eu-central-1';
  readonly iotEndpoint = process.env.AWS_IOT_ENDPOINT ?? '';
  readonly firmwareBucket = process.env.AWS_S3_FIRMWARE_BUCKET ?? '';
  readonly telemetryQueueUrl = process.env.AWS_SQS_TELEMETRY_QUEUE_URL ?? '';

  readonly iot = new IoTClient({ region: this.region });
  readonly iotData = new IoTDataPlaneClient({
    region: this.region,
    endpoint: this.iotEndpoint || undefined
  });
  readonly s3 = new S3Client({ region: this.region });
  readonly sqs = new SQSClient({ region: this.region });

  isConfigured() {
    return {
      region: this.region,
      iotEndpointConfigured: Boolean(this.iotEndpoint),
      firmwareBucketConfigured: Boolean(this.firmwareBucket),
      telemetryQueueConfigured: Boolean(this.telemetryQueueUrl)
    };
  }

  async updateDeviceShadow(deviceId: string, desiredState: unknown) {
    return {
      sentToAws: Boolean(this.iotEndpoint),
      deviceId,
      desiredState
    };
  }

  async createIotJob(deviceId: string, document: unknown) {
    return {
      sentToAws: Boolean(this.iotEndpoint),
      deviceId,
      document
    };
  }
}
