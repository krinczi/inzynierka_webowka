import { Injectable } from '@nestjs/common';
import { MockDataStore } from '../common/store/mock-data.store';

@Injectable()
export class UsersService {
  constructor(private readonly store: MockDataStore) {}

  async list() {
    await this.store.ready();
    return this.store.users.map((user) => ({
      id: user.id,
      email: user.email,
      name: user.name,
      systemRole: user.systemRole,
      createdAt: user.createdAt
    }));
  }
}
