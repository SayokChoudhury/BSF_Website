import { Global, Module } from '@nestjs/common';
import { AdmissionArchiveStorageService } from '../backup/admission-archive-storage.service.js';
import { ObjectStorageService } from './object-storage.service.js';

@Global()
@Module({
  providers: [ObjectStorageService, AdmissionArchiveStorageService],
  exports: [ObjectStorageService, AdmissionArchiveStorageService],
})
export class StorageModule {}
