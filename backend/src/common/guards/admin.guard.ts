import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { isAdminSession } from '../../modules/auth/admin-session';

export function hasAdminSession(request: Request) {
  const bearer = request.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  return isAdminSession(bearer ?? request.cookies?.['admin_token']);
}

export function requireAdminSession(request: Request) {
  if (!hasAdminSession(request)) {
    throw new UnauthorizedException('请先登录管理后台');
  }
}

/**
 * Admin 路由守卫
 * 校验请求中是否携带有效的管理员 token（存于 cookie 或 Authorization header）
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();

    requireAdminSession(request);
    return true;
  }
}
