"""Validate exact browser origins for CORS and account email links."""

from urllib.parse import urlsplit


def exact_origin(value: str, *, https_only: bool = False) -> str | None:
    if any(character.isspace() or ord(character) < 32 for character in value):
        return None
    if any(character in value for character in '\\*?#'):
        return None
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError:
        return None
    schemes = ('https',) if https_only else ('http', 'https')
    if (parsed.scheme not in schemes or not parsed.hostname or '@' in parsed.netloc
            or parsed.path not in ('', '/') or parsed.netloc.endswith(':')):
        return None
    host = parsed.hostname.lower()
    if ':' in host:
        host = f'[{host}]'
    default_port = 443 if parsed.scheme == 'https' else 80
    authority = f'{host}:{port}' if port is not None and port != default_port else host
    return f'{parsed.scheme}://{authority}'


def configured_origins(value: str) -> list[str]:
    origins = []
    for item in value.split(','):
        if not item.strip():
            continue
        origin = exact_origin(item.strip())
        if origin is None:
            raise RuntimeError('CORS_ALLOWED_ORIGINS must contain exact HTTP(S) origins.')
        if origin not in origins:
            origins.append(origin)
    return origins
