#!/bin/bash
cd "$(dirname "$0")"
PORT=8127
echo "PIXEL PRESS → http://localhost:$PORT/index.html"
(sleep 1 && open "http://localhost:$PORT/index.html") &
python3 serve.py $PORT
