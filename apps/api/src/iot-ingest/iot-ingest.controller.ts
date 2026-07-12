import { Body, Controller, Headers, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IotIngestMessageDto } from './dto/iot-ingest-message.dto';
import { IotIngestService } from './iot-ingest.service';

@ApiTags('iot-ingest')
@Controller('iot-ingest')
export class IotIngestController {
  constructor(private readonly iotIngestService: IotIngestService) {}

  @Post('messages')
  ingest(@Body() dto: IotIngestMessageDto, @Headers('x-iot-ingest-secret') ingestSecret?: string) {
    return this.iotIngestService.ingest(dto, ingestSecret);
  }
}
