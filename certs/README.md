# Database CA certificate

Put the database server's **public** CA certificate here as `platform-db-ca.crt` (see `docs/runbooks/db-roles-and-network.md`, TLS section). It is copied into the image at `/app/certs/`, and `PGSSLROOTCERT=/app/certs/platform-db-ca.crt` on Railway makes the app verify the server.

Only the public CA certificate belongs here. Never commit a private key.
