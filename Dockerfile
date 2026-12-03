# Small image: Python on Alpine, no compilers or extra tools.
FROM python:3.13-alpine
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY server/requirements.txt server/requirements.txt
RUN pip install --no-cache-dir -r server/requirements.txt
COPY server/ server/
COPY web/ web/
USER nobody
EXPOSE 8787
CMD ["python", "server/app.py"]
