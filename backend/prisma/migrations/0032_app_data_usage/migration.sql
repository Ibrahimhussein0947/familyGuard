-- 0032: mobile data used per app per day.
CREATE TABLE "app_data_usage" (
  "id" BIGSERIAL NOT NULL,
  "device_id" UUID NOT NULL,
  "usage_date" DATE NOT NULL,
  "package_name" VARCHAR(255) NOT NULL,
  "bytes" BIGINT NOT NULL,
  CONSTRAINT "app_data_usage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "app_data_usage_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "app_data_usage_device_id_usage_date_package_name_key" ON "app_data_usage"("device_id", "usage_date", "package_name");
CREATE INDEX "app_data_usage_usage_date_idx" ON "app_data_usage"("usage_date");
