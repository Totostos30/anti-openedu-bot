#!/usr/bin/env python3
"""Set the Telegram bot webhook without echoing credentials to the terminal."""

import getpass
import json
import sys
import urllib.error
import urllib.request


def main():
    worker_url = input("Worker URL (https://…workers.dev): ").strip().rstrip("/")
    bot_token = getpass.getpass("Telegram bot token (input hidden): ").strip()
    webhook_secret = getpass.getpass("TELEGRAM_WEBHOOK_SECRET set in Cloudflare (input hidden): ").strip()

    if not worker_url.startswith("https://") or not worker_url.endswith("workers.dev"):
        print("Ожидается HTTPS URL Worker вида https://имя.пользователь.workers.dev", file=sys.stderr)
        return 2
    if not bot_token or not webhook_secret:
        print("Токен и секрет не должны быть пустыми.", file=sys.stderr)
        return 2
    if len(webhook_secret) > 256 or any(ch not in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-" for ch in webhook_secret):
        print("Telegram secret token должен содержать только A-Z, a-z, 0-9, _ или - и быть не длиннее 256 символов.", file=sys.stderr)
        return 2

    endpoint = f"https://api.telegram.org/bot{bot_token}/setWebhook"
    body = json.dumps({
        "url": f"{worker_url}/telegram/webhook",
        "secret_token": webhook_secret,
        "allowed_updates": ["message"]
    }).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST"
    )

    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        print(f"Telegram API вернул HTTP {error.code}.", file=sys.stderr)
        return 1
    except Exception as error:
        print(f"Не удалось установить webhook: {error}", file=sys.stderr)
        return 1

    if not result.get("ok"):
        print("Telegram не подтвердил настройку webhook.", file=sys.stderr)
        return 1
    print("Webhook установлен. Токен и секрет не выводились.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
