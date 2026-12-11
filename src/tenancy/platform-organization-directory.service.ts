import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import type { PlatformOrganizationDirectoryQuery } from './platform-organization-directory.dto.js';

@Injectable()
export class PlatformOrganizationDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: PlatformOrganizationDirectoryQuery) {
    const search = query.q?.trim();
    const where: Prisma.OrganizationWhereInput = search
      ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { handle: { contains: search, mode: 'insensitive' } }] }
      : {};
    const rows = await this.prisma.organization.findMany({
      where,
      ...(query.after ? { cursor: { id: query.after }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      select: { id: true, name: true, handle: true, status: true, createdAt: true },
    });
    const hasMore = rows.length > query.limit;
    const organizations = hasMore ? rows.slice(0, query.limit) : rows;
    return {
      organizations,
      limit: query.limit,
      nextCursor: hasMore ? organizations.at(-1)?.id ?? null : null,
    };
  }
}
