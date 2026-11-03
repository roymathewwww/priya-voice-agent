@echo off
echo Starting Voice Agent Backend in Dev Mode...
rem Uses the main Python install (3.14), which has pipecat 1.4 + silero-vad.
rem The old .venv has pipecat 0.0.39 and no silero, which breaks end-of-turn detection.
python -m uvicorn main:app --reload
