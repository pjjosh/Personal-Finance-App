select
    transactions_initialized,
    registered_webhook is not null as webhook_registered,
    last_transactions_sync_at,
    last_webhook_at,
    last_error_code
from private.plaid_items;