#!/usr/bin/env python3
"""The master-data images Commons staging runs, as pinned by digest in oan-helm, for ci/promote_main.py.

    ci/commons_staging_pins.py [<values file or URL>]

Reads oan-helm's environments/staging/values/commons-services.yaml (main, by default) and prints one
<repository>@digest:sha256:<hex> per image this repository builds that Commons runs: master-data-ui (openg2p-master-data
.masterDataUi) and master-data-api (.masterDataAPI). Those are the artifacts UAT ran; main publishes exactly them.
Stops when a pin is missing, has no digest, or is not an openg2p/mds image of this repository's ECR naming.
Standard library only (no YAML parser on the agent): it reads the two image blocks by indentation.
"""
import re
import sys
import urllib.request

DEFAULT = ("https://raw.githubusercontent.com/Centre-for-Open-Societal-Systems/oan-helm/main/"
           "environments/staging/values/commons-services.yaml")
IMAGES = {"masterDataUi": "openg2p/mds/master-data-ui", "masterDataAPI": "openg2p/mds/master-data-api"}
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")


def read(source):
    if re.match(r"https?://", source):
        with urllib.request.urlopen(source, timeout=60) as response:
            return response.read().decode("utf-8")
    with open(source, encoding="utf-8") as handle:
        return handle.read()


def block(lines, start, indent):
    """The lines indented deeper than `indent` after lines[start]."""
    body = []
    for line in lines[start + 1:]:
        if line.strip() and not line.lstrip().startswith("#") and len(line) - len(line.lstrip()) <= indent:
            break
        body.append(line)
    return body


def image_of(lines, key):
    """{'repository': ..., 'digest': ...} of the image block under `key` (anywhere in the file, once)."""
    starts = [i for i, line in enumerate(lines) if re.match(r"^\s*%s:\s*(#.*)?$" % re.escape(key), line)]
    if len(starts) != 1:
        raise ValueError("%s: expected once in the values, found %d times" % (key, len(starts)))
    indent = len(lines[starts[0]]) - len(lines[starts[0]].lstrip())
    body = block(lines, starts[0], indent)
    images = [i for i, line in enumerate(body) if re.match(r"^\s*image:\s*(#.*)?$", line)]
    if not images:
        raise ValueError("%s has no image block" % key)
    image_indent = len(body[images[0]]) - len(body[images[0]].lstrip())
    fields = {}
    for line in block(body, images[0], image_indent):
        match = re.match(r"^\s*(repository|tag|digest):\s*['\"]?([^'\"\s#]+)", line)
        if match and len(line) - len(line.lstrip()) > image_indent:
            fields.setdefault(match.group(1), match.group(2))
    return fields


def pins(text):
    lines = text.splitlines()
    result = []
    for key, repository in IMAGES.items():
        fields = image_of(lines, key)
        found = fields.get("repository", "")
        if not found.endswith("/" + repository):
            raise ValueError("%s.image.repository is %r, not an image of %s" % (key, found, repository))
        digest = fields.get("digest") or ""
        if not digest and "@" in fields.get("tag", ""):
            digest = fields["tag"].split("@", 1)[1]
        if not DIGEST.fullmatch(digest):
            raise ValueError("%s is not pinned by digest (image.digest or tag@sha256:...)" % key)
        result.append("%s@digest:%s" % (repository, digest))
    return result


def main(argv):
    try:
        for line in pins(read(argv[1] if len(argv) > 1 else DEFAULT)):
            print(line)
    except (ValueError, OSError) as error:
        print("STOP: %s" % error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
