import { Controller, Header, Post, Body, UnauthorizedException } from '@nestjs/common';
import { createAdminSession } from './admin-session';

@Controller('auth')
export class AuthController {
  @Post('login')
  @Header('Cache-Control', 'no-store')
  login(@Body() body: { password: string }) {
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword || body?.password !== adminPassword) {
      throw new UnauthorizedException('密码错误');
    }
    return { token: createAdminSession() };
  }
}
