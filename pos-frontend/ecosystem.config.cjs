// pos-frontend/ecosystem.config.cjs
module.exports = {
  apps: [{
    name: "pos-front-principal",
    script: "npm",
    args: "run dev",
    
    // --- LA CLAVE ESTÁ AQUÍ ---
    // 'interpreter' le dice a PM2 que no intente adivinar,
    // sino que use el shell del sistema para ejecutar el comando.
    // En Windows, esto asegura que 'npm' se encuentre y se ejecute correctamente.
    interpreter: "cmd", 
    interpreter_args: "/C",
    
    // El resto de la configuración se mantiene igual
    cwd: __dirname,
    watch: false,
    env: {
      "NODE_ENV": "development",
    }
  }]
};