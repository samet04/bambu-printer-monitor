FROM python:3.12-slim

LABEL org.opencontainers.image.title="Bambu Printer Monitor" \
      org.opencontainers.image.description="Wall/tablet dashboard for Bambu Lab 3D printers, powered by the Home Assistant Bambu Lab integration" \
      org.opencontainers.image.licenses="CC-BY-NC-SA-4.0"

ENV PYTHONUNBUFFERED=1 \
    PORT=8080 \
    DATA_DIR=/data \
    TZ=UTC

# ffmpeg is only needed for the camera source "Direct from printer" (RTSP → HLS, no re-encoding)
RUN apt-get update \
 && apt-get install -y --no-install-recommends tzdata ca-certificates ffmpeg \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -r -u 10001 monitor \
 && mkdir /data && chown monitor /data

WORKDIR /srv
COPY app/ /srv/app/
# NAS file permissions are often restrictive – make the app readable for the container user
RUN chmod -R a+rX /srv/app

USER monitor
VOLUME /data
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
  CMD python -c "import urllib.request,os;urllib.request.urlopen('http://127.0.0.1:%s/healthz'%os.environ.get('PORT','8080'),timeout=4)"

CMD ["python", "app/server.py"]
