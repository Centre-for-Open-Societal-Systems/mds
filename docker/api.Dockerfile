# OAN master-data-api: the pinned official image plus the COSS API hook. Nothing in the image
# changes: Python imports sitecustomize from PYTHONPATH at start-up, and the hook patches the
# API from there (docs/EXTENSION.md). The upstream version is the BASE_IMAGE build argument.
ARG BASE_IMAGE
FROM ${BASE_IMAGE}
COPY sitecustomize.py /opt/mds-hooks/sitecustomize.py
ENV PYTHONPATH=/opt/mds-hooks
