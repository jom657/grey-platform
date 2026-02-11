# Deployment Guide

## Railway Deployment

This project is deployed on Railway at: https://mm-tasktracker-production.up.railway.app

### Automatic Deployment (Recommended)

GitHub pushes automatically trigger Railway builds. The `railway.toml` config disables Docker caching to ensure fresh builds.

```bash
git add .
git commit -m "Your changes"
git push origin master
```

Railway will automatically:
1. Detect the push via GitHub integration
2. Build fresh Docker image (cache disabled)
3. Deploy the new container
4. Run healthcheck

### Manual Deployment (Fallback)

If auto-deploy fails or you need to deploy local changes not yet pushed:

#### Prerequisites

1. Install Railway CLI:
   ```bash
   npm install -g @railway/cli
   ```

2. Login to Railway:
   ```bash
   railway login
   ```

3. Link the project (one-time setup):
   ```bash
   railway link -p mm-tasktracker -s mm-tasktracker
   ```

#### Deploy Command

```bash
cd mm_tracker
railway up
```

This uploads local files directly to Railway, bypassing GitHub.

### Verify Deployment

Check deployment status:
```bash
railway service status
```

View build logs:
```bash
railway logs --build --latest -n 100
```

View runtime logs:
```bash
railway logs -n 50
```

### Troubleshooting

#### Stale Builds / Cached Docker Layers

If Railway uses cached Docker layers and doesn't pick up your changes:

1. **Use `railway up`** instead of GitHub-triggered deploys
2. If still cached, modify the Dockerfile cache-bust line:
   ```dockerfile
   RUN echo "Build v3: $(date +%s)"
   ```
3. Bump version in package.json

#### Build Fails with Prisma Error

If build fails with "datasource.url property is required":
- This happens when `prisma db push` runs during Docker build (no DATABASE_URL available)
- Solution: Only use `prisma generate` in build script, run `prisma db push` locally

### Environment Variables

Set via Railway CLI:
```bash
railway variables --set "KEY=value"
```

Required variables are configured in Railway dashboard.

### Database Migrations

Run Prisma migrations locally (not during Docker build):
```bash
npx prisma db push
```

The database is already synced with the schema.
