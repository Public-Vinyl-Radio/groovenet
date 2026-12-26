from provider_ytdlp import app_api


def test_the_client_follows_app_url_and_is_shared(monkeypatch):
    app_api._client.cache_clear()
    monkeypatch.setenv("APP_URL", "http://app.test:3000")

    client = app_api.get_groovenet_client()

    assert client is app_api.get_groovenet_client()
    assert client.base_url.rstrip("/") == "http://app.test:3000"
    app_api._client.cache_clear()
