import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SessionUser, SystemRole } from '../common/types';
import { UpdateFirmwareReleaseDto } from './dto/update-firmware-release.dto';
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

  @Patch(':id/deprecate')
  @Roles(SystemRole.SystemAdmin)
  deprecate(
    @Param('id') id: string,
    @Body() dto: UpdateFirmwareReleaseDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.firmwareService.deprecate(id, user, dto.cancelActiveJobs);
  }

  @Patch(':id/restore')
  @Roles(SystemRole.SystemAdmin)
  restore(
    @Param('id') id: string,
    @Body() _dto: UpdateFirmwareReleaseDto,
    @CurrentUser() user: SessionUser
  ) {
    return this.firmwareService.restore(id, user);
  }
}
