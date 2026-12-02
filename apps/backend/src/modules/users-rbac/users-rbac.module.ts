import { Module } from '@nestjs/common';
import { RolesController } from './roles.controller.js';
import { UsersController } from './users-rbac.controller.js';
import { UsersRbacService } from './users-rbac.service.js';

@Module({
  controllers: [UsersController, RolesController],
  providers: [UsersRbacService],
  exports: [UsersRbacService],
})
export class UsersRbacModule {}
