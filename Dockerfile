# Imagen pequeña: Python sobre Alpine, sin compiladores ni herramientas extra.
FROM python:3.13-alpine
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY servidor/requirements.txt servidor/requirements.txt
RUN pip install --no-cache-dir -r servidor/requirements.txt
COPY servidor/ servidor/
COPY web/ web/
USER nobody
EXPOSE 8787
CMD ["python", "servidor/app.py"]
