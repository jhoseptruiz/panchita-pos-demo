// jest.config.cjs
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/src/setupTests.ts'],
  moduleNameMapper: {
    '\\.(css|less|scss|sass)$': 'identity-obj-proxy',
  },
  // --- LA CORRECCIÓN ESTÁ AQUÍ ---
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: {
          // Le decimos a ts-jest que compile con estas opciones,
          // que son necesarias para React.
          jsx: 'react-jsx',
          esModuleInterop: true,
        },
      },
    ],
  },
};