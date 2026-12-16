"""Import an already authorised Telegram Desktop ``tdata`` on the archive server."""

import asyncio
import json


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
        await asyncio.wait_for(client.connect(), 30)
        user = await asyncio.wait_for(client.get_me(), 30)
        if not user or user.bot:
            raise ValueError("Требуется обычный аккаунт Telegram")
        session = StringSession.save(client.session)
        if not session:
            raise ValueError("Пустой сеанс Telegram")
        # This is deliberately stored only on the server in the admin DB.
        payload = json.dumps([client.api_id, client.api_hash, session], separators=(",", ":")).encode()
        return user, payload
    finally:
        await client.disconnect()
