import "dotenv/config";
export const config = {
  port: Number(process.env.PORT || 3000),
  databaseUrl:
    process.env.DATABASE_URL ||
    "postgres://broker:broker@127.0.0.1:54328/brokerlab",
  rabbitUrl: process.env.RABBITMQ_URL || "amqp://broker:broker@127.0.0.1:56728",
  mockUrl: process.env.MOCK_LLM_URL || "http://127.0.0.1:4001",
  testEnabled: process.env.LAB_TEST_ENABLED === "true",
  testToken: process.env.LAB_TEST_TOKEN || "",
};
