from pathlib import Path

path = Path("main.py")
text = path.read_text(encoding="utf-8")

old_snippet = """        if isinstance(frame, EndFrame):
            logger.info("[PIPELINE] SINK <- EndFrame. Closing WebSocket.")
            try:
                await self.ws.close(code=1000, reason="Conversation completed")"""

new_snippet = """        if isinstance(frame, EndFrame):
            logger.info("[PIPELINE] SINK <- EndFrame. Allowing audio playback to drain before closing WebSocket.")
            try:
                await asyncio.sleep(2.5)
                await self.ws.close(code=1000, reason="Conversation completed")"""

if old_snippet in text:
    path.write_text(text.replace(old_snippet, new_snippet, 1), encoding="utf-8")
    print("SUCCESS: main.py updated!")
else:
    print("WARNING: old_snippet not found in main.py")
