export default {
    transform: {}, // Desactiva transformaciones de Babel para usar soporte nativo de ESM
    testEnvironment: 'node',
    moduleFileExtensions: ['js', 'json', 'node'],
    testMatch: ['**/tests/**/*.test.js'],
    verbose: true,
    forceExit: true, // Forzar salida tras tests (útil con conexiones DB persistentes)
    setupFilesAfterEnv: ['./tests/helpers/setup.js'] // Setup global (opcional)
};
