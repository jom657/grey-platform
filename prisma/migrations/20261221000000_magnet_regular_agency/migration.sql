UPDATE "Agency"
SET features = ARRAY(
  SELECT DISTINCT f FROM unnest(features || ARRAY[
    'tool:lsa','tool:gbp','tool:content','tool:seo-fixes','tool:photos','tool:video','tool:vault','tool:analytics','tool:tasks',
    'automation:blog-social','automation:seo-autopilot','automation:monthly-highlights','automation:photo-optimization'
  ]) AS f
)
WHERE id = 'agency_magnet';
