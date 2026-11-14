"""Round-trip an HSC Plugins backup through the local AWS Emulator."""
import argparse
import hashlib
import json
import uuid
from configparser import ConfigParser
from pathlib import Path


def validated_backup(path):
    payload = path.read_bytes()
    backup = json.loads(payload)
    plugins = backup.get("plugins") if isinstance(backup, dict) else None
    if not isinstance(backup, dict) or backup.get("schemaVersion") != 1 or not isinstance(plugins, list) or not plugins:
        raise ValueError("Se requiere un respaldo HSC - Plugins con al menos una ficha.")
    fields = ("path", "title", "description", "icon", "markdown")
    if any(not isinstance(plugin, dict) or any(not isinstance(plugin.get(key), str) for key in fields)
           for plugin in plugins):
        raise ValueError("El respaldo contiene una ficha incompleta.")
    return payload, len(plugins)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backup", type=Path)
    parser.add_argument("--port", type=int, default=9297)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Puerto fuera de rango.")

    import boto3
    from botocore.config import Config

    payload, count = validated_backup(args.backup)
    config_dir = Path.home() / ".aws" / "emulator" / str(args.port)
    credentials = ConfigParser(interpolation=None)
    with (config_dir / "emulator_credentials").open() as source:
        credentials.read_file(source)
    profile = credentials["default"]
    client = boto3.client(
        "s3",
        endpoint_url=f"https://127.0.0.1:{args.port}",
        region_name="us-east-1",
        aws_access_key_id=profile["aws_access_key_id"],
        aws_secret_access_key=profile["aws_secret_access_key"],
        aws_session_token=profile.get("aws_session_token"),
        verify=str(config_dir / "ca.pem"),
        config=Config(s3={"addressing_style": "path"}, inject_host_prefix=False,
                      connect_timeout=5, read_timeout=10, retries={"total_max_attempts": 1},
                      proxies={}),
    )
    bucket = f"hsc-plugins-test-{uuid.uuid4().hex}"
    key = "hsc-plugins-backup.json"
    client.create_bucket(Bucket=bucket)
    try:
        client.put_object(Bucket=bucket, Key=key, Body=payload, ContentType="application/json")
        response = client.get_object(Bucket=bucket, Key=key)
        stream = response["Body"]
        try:
            recovered = stream.read()
        finally:
            stream.close()
        if recovered != payload:
            raise RuntimeError("El contenido recuperado no coincide con el respaldo.")
        print(f"{count} ficha(s) verificadas · SHA-256 {hashlib.sha256(recovered).hexdigest()}")
    finally:
        client.delete_object(Bucket=bucket, Key=key)
        client.delete_bucket(Bucket=bucket)


if __name__ == "__main__":
    main()
