import jwt from 'jsonwebtoken';
import * as authService from '../services/auth.service.js';
import * as sessionService from '../services/cashSession.service.js';

export const login = async (req, res, next) => {
    const { rut, password, barcode, forceCloseActive } = req.body;

    if (!barcode && (!rut || !password)) {
        return res.status(400).json({ message: 'Se requiere RUT y contraseña, o un código de barras.' });
    }

    try {
        const employee = await authService.authenticateUser({ rut, password, barcode });

        if (!employee) {
            return res.status(401).json({ message: 'Credenciales inválidas' });
        }

        // Payload del Token
        const userPayload = {
            id: employee.id,
            name: `${employee.firstName} ${employee.lastName || ''}`.trim(),
            role: employee.role,
            rut: employee.rut
        };

        // K7. Con una caja abierta, quién entra decide qué pasa con ese turno:
        //   la dueña del turno   lo sigue (volver a entrar nunca se lo cierra);
        //   un admin             lo sigue (revisar en la caja no le cierra el
        //                        turno a la cajera);
        //   otra cajera          lo cierra "sin contar" (K6) y abre el suyo, o
        //                        se le rechaza si quería seguirlo: el faltante
        //                        quedaría a nombre de la otra.
        const activa = await sessionService.getActiveSession();
        if (activa) {
            const esDuena = activa.employee?.id === employee.id;
            const esAdmin = employee.role === 'admin';
            if (!esDuena && !esAdmin) {
                if (forceCloseActive) {
                    await sessionService.forceCloseActiveSession();
                } else {
                    const duena = activa.employee ? `${activa.employee.firstName} ${activa.employee.lastName || ''}`.trim() : 'otra persona';
                    return res.status(403).json({
                        message: `La caja está abierta a nombre de ${duena}. Sólo ${duena} o un administrador puede seguir ese turno.`
                    });
                }
            }
        }

        const token = jwt.sign(userPayload, process.env.JWT_SECRET, { expiresIn: '12h' });

        res.json({ token, user: userPayload });

    } catch (err) {
        console.error("Login Error:", err);
        next(err);
    }
};

export const getSessionStatus = async (req, res, next) => {
    try {
        const session = await sessionService.getActiveSession();
        if (session) {
            res.json({
                isActive: true,
                employeeName: session.employee ? `${session.employee.firstName} ${session.employee.lastName || ''}`.trim() : 'Desconocido',
                employeeRut: session.employee ? session.employee.rut : null,
                startTime: session.startTime
            });
        } else {
            res.json({ isActive: false });
        }
    } catch (err) {
        next(err);
    }
};