"""Fetch the pinned Caddy test tool; never install or start a system service."""
import hashlib
import io
from pathlib import Path
import sys
import tarfile
import urllib.request

VERSIONS={
    '2.11.9':('sha256','5b8cb7faf8726a2028ad96a66e54e6e81e8f361bc6175e5d22bbd997cc5177fb'),
    '2.4.6':('sha512','ecdcf8ecf6ba92032b27bc935e3ca18b192b25ff54ecfc26bc685ac71c6fe66a6d387cfd085d786533e20f3df3db86e18709a9556d86f1745e9358cc0984973e'),
}

def prepare(target,version='2.11.9'):
    algorithm,digest=VERSIONS[version]
    url=f'https://github.com/caddyserver/caddy/releases/download/v{version}/caddy_{version}_linux_amd64.tar.gz'
    with urllib.request.urlopen(url,timeout=60) as response:data=response.read(64*1024*1024+1)
    if len(data)>64*1024*1024 or hashlib.new(algorithm,data).hexdigest()!=digest:raise ValueError('Gateway test tool checksum mismatch')
    with tarfile.open(fileobj=io.BytesIO(data),mode='r:gz') as archive:
        item=archive.getmember('caddy')
        if not item.isfile() or not 0<item.size<128*1024*1024:raise ValueError('Invalid gateway test tool')
        binary=archive.extractfile(item).read()
    target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(binary);target.chmod(0o700)

if __name__=='__main__':prepare(Path(sys.argv[1]),sys.argv[2] if len(sys.argv)>2 else '2.11.9')
