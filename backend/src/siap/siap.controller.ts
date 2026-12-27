import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { SiapService } from './siap.service';
import { MarkKehadiranDto } from './dto/mark-kehadiran.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { SessionRef, isSessionRef } from '../session/session-store';
import { sessionDead } from '../session/live-session';

/** Express-style request once JwtAuthGuard has attached the parsed JWT claims. */
interface AuthedRequest {
  user?: { sub?: string; clientId?: string; sessionGeneration?: unknown; [k: string]: unknown };
}

function requireSessionRef(req: AuthedRequest): SessionRef {
  if (!isSessionRef(req.user)) {
    throw sessionDead();
  }
  return {
    sub: req.user.sub,
    clientId: req.user.clientId,
    sessionGeneration: req.user.sessionGeneration,
  };
}

@UseGuards(JwtAuthGuard)
@Controller('api/siap')
export class SiapController {
  constructor(private readonly siapService: SiapService) {}

  @Get('profile')
  async getProfile(@Req() req: AuthedRequest) {
    return this.siapService.getProfile(requireSessionRef(req));
  }

  @Get('irs')
  async getIrs(@Req() req: AuthedRequest) {
    return this.siapService.getIrs(requireSessionRef(req));
  }

  @Get('khs')
  async getKhs(@Req() req: AuthedRequest) {
    return this.siapService.getKhs(requireSessionRef(req));
  }

  @Get('lecturers')
  async getLecturers(@Req() req: AuthedRequest) {
    return this.siapService.getLecturers(requireSessionRef(req));
  }

  @Get('notifications')
  async getNotifications(@Req() req: AuthedRequest) {
    return this.siapService.getNotifications(requireSessionRef(req));
  }

  @Get('jadwal')
  async getJadwal(@Req() req: AuthedRequest) {
    return this.siapService.getJadwal(requireSessionRef(req));
  }

  @Get('absen')
  async getAbsen(@Req() req: AuthedRequest) {
    return this.siapService.getAbsen(requireSessionRef(req));
  }

  @Get('kehadiran/:id')
  async getKehadiran(@Param('id') id: string, @Req() req: AuthedRequest) {
    if (!/^\d+$/.test(id)) {
      throw new HttpException(
        { message: 'ID kehadiran tidak valid' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return await this.siapService.getKehadiran(requireSessionRef(req), id);
  }

  @Get('nilai/:id/detail')
  async getNilaiDetail(@Param('id') id: string, @Req() req: AuthedRequest) {
    // Full SIAP detail-id: `<id_irs>#<nim>#<kode>` (contains `#`).
    if (!/^\d+(?:#\d+){1,2}$/.test(id)) {
      throw new HttpException(
        { message: 'ID nilai tidak valid' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return await this.siapService.getNilaiDetail(requireSessionRef(req), id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('kehadiran')
  async markKehadiran(@Req() req: AuthedRequest, @Body() body: MarkKehadiranDto) {
    if (!body?.token) {
      throw new HttpException(
        { message: 'token QR wajib diisi' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return await this.siapService.markKehadiran(requireSessionRef(req), body.token);
  }

  @Post('notifications/:id/unread')
  async markNotification(@Param('id') id: string, @Req() req: AuthedRequest) {
    if (!/^\d+$/.test(id)) {
      throw new HttpException(
        { message: 'ID notifikasi tidak valid' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.siapService.markNotification(requireSessionRef(req), id);
  }
}
