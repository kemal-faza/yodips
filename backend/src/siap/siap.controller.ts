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
import { sessionRefFromUser } from '../session/live-session';

/** Express-style request once JwtAuthGuard has attached the parsed JWT claims. */
interface AuthedRequest {
  user?: {
    sub?: string;
    clientId?: string;
    sessionGeneration?: unknown;
    [k: string]: unknown;
  };
}

@UseGuards(JwtAuthGuard)
@Controller('api/siap')
export class SiapController {
  constructor(private readonly siapService: SiapService) {}

  @Get('profile')
  async getProfile(@Req() req: AuthedRequest) {
    return this.siapService.getProfile(sessionRefFromUser(req.user));
  }

  @Get('irs')
  async getIrs(@Req() req: AuthedRequest) {
    return this.siapService.getIrs(sessionRefFromUser(req.user));
  }

  @Get('khs')
  async getKhs(@Req() req: AuthedRequest) {
    return this.siapService.getKhs(sessionRefFromUser(req.user));
  }

  @Get('lecturers')
  async getLecturers(@Req() req: AuthedRequest) {
    return this.siapService.getLecturers(sessionRefFromUser(req.user));
  }

  @Get('notifications')
  async getNotifications(@Req() req: AuthedRequest) {
    return this.siapService.getNotifications(sessionRefFromUser(req.user));
  }

  @Get('jadwal')
  async getJadwal(@Req() req: AuthedRequest) {
    return this.siapService.getJadwal(sessionRefFromUser(req.user));
  }

  @Get('absen')
  async getAbsen(@Req() req: AuthedRequest) {
    return this.siapService.getAbsen(sessionRefFromUser(req.user));
  }

  @Get('kehadiran/:id')
  async getKehadiran(@Param('id') id: string, @Req() req: AuthedRequest) {
    if (!/^\d+$/.test(id)) {
      throw new HttpException(
        { message: 'ID kehadiran tidak valid' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return await this.siapService.getKehadiran(
      sessionRefFromUser(req.user),
      id,
    );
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
    return await this.siapService.getNilaiDetail(
      sessionRefFromUser(req.user),
      id,
    );
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('kehadiran')
  async markKehadiran(
    @Req() req: AuthedRequest,
    @Body() body: MarkKehadiranDto,
  ) {
    if (!body?.token) {
      throw new HttpException(
        { message: 'token QR wajib diisi' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return await this.siapService.markKehadiran(
      sessionRefFromUser(req.user),
      body.token,
    );
  }

  @Post('notifications/:id/unread')
  async markNotification(@Param('id') id: string, @Req() req: AuthedRequest) {
    if (!/^\d+$/.test(id)) {
      throw new HttpException(
        { message: 'ID notifikasi tidak valid' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.siapService.markNotification(sessionRefFromUser(req.user), id);
  }
}
