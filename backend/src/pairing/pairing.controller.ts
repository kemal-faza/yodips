import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { isSessionRef } from '../session/session-store';
import { sessionDead } from '../session/live-session';
import { ConsumeDto } from './dto/pair.dto';
import { PairingService } from './pairing.service';

interface AuthedRequest {
  user?: { sub?: string; clientId?: string; sessionGeneration?: unknown; [k: string]: unknown };
}

@Controller('api/auth')
export class PairingController {
  constructor(private readonly pairing: PairingService) {}

  // Minta kode pairing: butuh JWT valid (kode terikat ke sesi token itu).
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('pair/request')
  async request(@Req() req: { user?: AuthedRequest['user'] }) {
    if (!isSessionRef(req.user)) {
      throw sessionDead();
    }
    return this.pairing.requestPairing({
      sub: req.user.sub,
      clientId: req.user.clientId,
      sessionGeneration: req.user.sessionGeneration,
    });
  }

  // Konsumsi kode ADALAH mekanisme login (menerbitkan JWT) → publik, throttle ketat.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('pair/consume')
  consume(@Body() dto: ConsumeDto) {
    return this.pairing.consume(dto.code, dto.clientId);
  }

  // Status kode (polling web): read-only, tak mengonsumsi. Hanya pemilik
  // (sub dari JWT) yang bisa menanyakan kodenya sendiri — anti-oracle.
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('pair/status')
  status(@Req() req: any, @Query('code') code?: unknown) {
    // Repeated `?code=a&code=b` arrives as an array; never pass it to
    // string normalization (would be a 500). Treat non-string as invalid.
    return this.pairing.statusFor(
      req.user?.sub,
      typeof code === 'string' ? code : '',
    );
  }
}
