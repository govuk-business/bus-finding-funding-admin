// Keeps the website's own logs out of the test results. Set LOG_LEVEL to see them
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'fatal'

export default {
  transform: {
    '^.+\\.tsx?$': ['ts-jest'],
  },
  collectCoverageFrom: ['server/**/*.ts'],
  testMatch: ['<rootDir>/server/**/*.test.ts'],
  testPathIgnorePatterns: ['/node_modules/', '/dist/'],
  testEnvironment: 'node',
}
