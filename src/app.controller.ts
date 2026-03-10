import { Controller, Get } from '@nestjs/common';
import { PrismaService } from './lib/prisma.service';

@Controller()
export class AppController {
    constructor(private prisma: PrismaService) { }

    @Get('health')
    async checkHealth() {
        try {
            await this.prisma.$queryRaw`SELECT 1`;
            return {
                status: 'ok',
                database: 'connected',
                timestamp: new Date().toISOString()
            };
        } catch (error) {
            return {
                status: 'error',
                database: 'disconnected',
                timestamp: new Date().toISOString()
            };
        }
    }
}
