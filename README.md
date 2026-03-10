# WhatsApp Restaurant Bot

A WhatsApp-based restaurant ordering system with AI-powered conversation handling.

## Tech Stack

- **Backend**: NestJS + Prisma
- **Database**: PostgreSQL
- **Workflow**: n8n
- **AI**: Claude/GPT
- **Messaging**: Meta Cloud API (WhatsApp)
- **Payments**: Paystack

## Quick Start

```bash
# Install dependencies
npm install

# Set up environment
cp .env.example .env
# Edit .env with your credentials

# Run database migrations
npx prisma migrate dev

# Seed sample menu
npx prisma db seed

# Start development server
npm run dev
```

## Project Structure

```
├── prisma/           # Database schema & migrations
├── src/
│   ├── modules/      # Feature modules
│   │   ├── restaurant/
│   │   ├── session/
│   │   ├── orders/
│   │   ├── payments/
│   │   └── whatsapp/
│   └── lib/          # Shared utilities
└── n8n/              # Workflow export
```

## Environment Variables

See `.env.example` for required configuration.
