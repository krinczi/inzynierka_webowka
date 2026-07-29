import {
  BadRequestException,
  Controller,
  Get,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SystemRole } from '../common/types';
import { FirmwareService } from './firmware.service';

interface UploadedFirmwareFile {
  originalname: string;
  buffer: Buffer;
  size: number;
}

@ApiTags('firmware')
@ApiBearerAuth()
@Controller('firmware')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FirmwareController {
  constructor(private readonly firmwareService: FirmwareService) {}

  @Get()
  list() {
    return this.firmwareService.list();
  }

  @Get('trust-anchor')
  trustAnchor() {
    return this.firmwareService.trustAnchorInfo();
  }

  @Post('upload')
  @Roles(SystemRole.SystemAdmin)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        files: 1,
        fileSize: 512 * 1024
      }
    })
  )
  @ApiOperation({ summary: 'Validate and upload a signed STM32H753 OTA3 package' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary'
        }
      }
    }
  })
  upload(@UploadedFile() file?: UploadedFirmwareFile) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Wybierz podpisany plik .ota.bin.');
    }
    return this.firmwareService.upload(file);
  }
}
