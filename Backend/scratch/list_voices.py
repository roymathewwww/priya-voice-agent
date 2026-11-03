import asyncio
import edge_tts

async def main():
    voices = await edge_tts.list_voices()
    filtered = [v for v in voices if "-IN" in v["Locale"] or v["Locale"].startswith("en-")]
    for v in filtered:
        print(f"{v['ShortName']:<35} | {v['Gender']:<7} | {v['Locale']}")

if __name__ == "__main__":
    asyncio.run(main())
