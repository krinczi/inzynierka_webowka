import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { MockDataStore } from '../common/store/mock-data.store';
import { CreateFirmwareDto } from './dto/create-firmware.dto';

@Injectable()
export class FirmwareService {
  constructor(private readonly store: MockDataStore) {}

  async list() {
    await this.store.ready();
    return this.store.firmware.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async create(dto: CreateFirmwareDto) {
    await this.store.ready();
    const firmware = {
      id: randomUUID(),
      ...dto,
      createdAt: new Date().toISOString()
    };
    this.store.firmware.push(firmware);
    return firmware;
  }
}
