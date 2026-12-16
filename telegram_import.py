"""Import an already authorised Telegram Desktop ``tdata`` on the archive server."""

import asyncio
import json
from types import SimpleNamespace


def offline_user(desktop):
    """Build the minimal account record when the VPS cannot reach Telegram."""
    account = desktop.mainAccount
    user_id = getattr(account, "UserId", None) if account else None
    if type(user_id) is not int or not 0 < user_id < 2**63:
        raise ValueError("Не удалось определить аккаунт Telegram")
    return SimpleNamespace(id=user_id, bot=False, first_name="Telegram", last_name="", username="")


async def import_tdata(path, passcode=None):
    """Return the Telegram user and a server-only session payload.

    The web layer never receives the Telegram session.  This function runs on
    the archive host after the uploaded folder has been written there.
    """
    from opentele2.api import API, UseCurrentSession
    from opentele2.td import TDesktop
    from telethon.sessions import StringSession

    desktop = await asyncio.to_thread(TDesktop, path, passcode=passcode or None)
    client = await desktop.ToTelethon(flag=UseCurrentSession, api=API.TelegramDesktop)
    try:
        try:
            await asyncio.wait_for(client.connect(), 30)
            user = await asyncio.wait_for(client.get_me(), 30)
            if not user or user.bot:
                raise ValueError("Требуется обычный аккаунт Telegram")
        except (OSError, ConnectionError, asyncio.TimeoutError):
            # The auth key and Telegram user id are already present in tdata.
            # A VPS may have no route to Telegram even though the folder is
            # valid; keep the import usable and let later account operations
            # report connectivity problems separately.
            user = offline_user(desktop)
        session = StringSession.save(client.session)
        if not session:
            raise ValueError("Пустой сеанс Telegram")
        # This is deliberately stored only on the server in the admin DB.
        payload = json.dumps([client.api_id, client.api_hash, session], separators=(",", ":")).encode()
        return user, payload
    finally:
        await client.disconnect()
