# n8n Workflow Setup

## How to Import

1. Open your n8n instance
2. Go to **Workflows** → **Import from File**
3. Select `whatsapp-bot-workflow.json`
4. Update credentials (see below)

## Required Credentials

### 1. OpenAI API (for AI Agent)
- Name: `OpenAI API`
- API Key: Your OpenAI API key

### 2. WhatsApp Token (HTTP Header Auth)
- Name: `WhatsApp Token`
- Header Name: `Authorization`
- Header Value: `Bearer YOUR_WHATSAPP_ACCESS_TOKEN`

## Environment Variables

Set these in your n8n instance:

```
API_URL=http://localhost:3000     # Your backend API URL
WHATSAPP_PHONE_ID=your_phone_id   # Meta WhatsApp Phone Number ID
```

## Workflow Flow

```
1. Webhook (receives from Meta Cloud API)
   ↓
2. Extract Message (parse phone, text, type)
   ↓
3. Load Session + Menu + Restaurant (parallel HTTP requests)
   ↓
4. Build AI Context (combine all data)
   ↓
5. AI Agent (Claude processes with system prompt)
   ↓
6. Parse AI Response (extract JSON intent)
   ↓
7. Route by Intent (switch node)
   ├─ add/update/remove → Execute Cart Action
   ├─ confirm_order → Create Order
   ├─ start_payment → Initiate Payment
   └─ default → Skip to session update
   ↓
8. Update Session (save upsell state, order type)
   ↓
9. Send WhatsApp (respond via Meta API)
   ↓
10. Respond to Webhook (complete request)
```

## Testing

1. Activate the workflow
2. Copy webhook URL: `https://your-n8n.com/webhook/restaurant-bot`
3. Test with curl:

```bash
curl -X POST https://your-n8n.com/webhook/restaurant-bot \
  -H "Content-Type: application/json" \
  -d '{
    "phone": "2348012345678",
    "message": "Hi! I want to order food"
  }'
```

## Connecting to Meta Cloud API

1. Set your n8n webhook URL in Meta Developer Console
2. Add `restaurant-bot` as the webhook path
3. Use `WHATSAPP_VERIFY_TOKEN` for verification
