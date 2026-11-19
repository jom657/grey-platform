-- Post video dialog: channels to post a post's video to once it can go.
ALTER TABLE "BlogVideo" ADD COLUMN "autoShareChannels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "BlogVideo" ADD COLUMN "autoShareById" TEXT;
