// UI metadata is kept separate from the Formula.js execution bundle.
const entries = [
  ['SUM', 'Suma', 'SUM(1,2,3)'], ['AVERAGE', 'Promedio', 'AVERAGE([2,4,6])'], ['MIN', 'Mínimo', 'MIN(3,7,2)'], ['MAX', 'Máximo', 'MAX(3,7,2)'],
  ['ABS', 'Valor absoluto', 'ABS(-5)'], ['SQRT', 'Raíz cuadrada', 'SQRT(81)'], ['POWER', 'Potencia', 'POWER(2,8)'], ['ROUND', 'Redondear', 'ROUND(3.14159,2)'],
  ['ROUNDUP', 'Redondear hacia arriba', 'ROUNDUP(3.14159,2)'], ['ROUNDDOWN', 'Redondear hacia abajo', 'ROUNDDOWN(3.14159,2)'], ['INT', 'Entero inferior', 'INT(3.8)'], ['TRUNC', 'Truncar', 'TRUNC(3.14159,2)'],
  ['MOD', 'Resto', 'MOD(17,5)'], ['CEILING', 'Múltiplo superior', 'CEILING(4.2,1)'], ['FLOOR', 'Múltiplo inferior', 'FLOOR(4.8,1)'], ['SIGN', 'Signo', 'SIGN(-8)'],
  ['EXP', 'Exponencial', 'EXP(1)'], ['LN', 'Logaritmo natural', 'LN(EXP(1))'], ['LOG', 'Logaritmo', 'LOG(100,10)'], ['LOG10', 'Logaritmo base 10', 'LOG10(1000)'],
  ['PI', 'Pi', 'PI()'], ['SIN', 'Seno en radianes', 'SIN(PI()/2)'], ['COS', 'Coseno en radianes', 'COS(0)'], ['TAN', 'Tangente en radianes', 'TAN(0)'],
  ['ASIN', 'Arcoseno', 'ASIN(1)'], ['ACOS', 'Arcocoseno', 'ACOS(1)'], ['ATAN', 'Arcotangente', 'ATAN(1)'], ['ATAN2', 'Arcotangente de coordenadas', 'ATAN2(1,1)'],
  ['SINH', 'Seno hiperbólico', 'SINH(0)'], ['COSH', 'Coseno hiperbólico', 'COSH(0)'], ['TANH', 'Tangente hiperbólica', 'TANH(0)'], ['DEGREES', 'Radianes a grados', 'DEGREES(PI())'],
  ['RADIANS', 'Grados a radianes', 'RADIANS(180)'], ['FACT', 'Factorial', 'FACT(5)'], ['FACTDOUBLE', 'Factorial doble', 'FACTDOUBLE(7)'], ['COMBIN', 'Combinaciones', 'COMBIN(5,2)'],
  ['COMBINA', 'Combinaciones con repetición', 'COMBINA(3,2)'], ['PERMUT', 'Permutaciones', 'PERMUT(5,2)'], ['PERMUTATIONA', 'Permutaciones con repetición', 'PERMUTATIONA(3,2)'], ['GCD', 'Máximo común divisor', 'GCD(24,36)'],
  ['LCM', 'Mínimo común múltiplo', 'LCM(4,6)'], ['PRODUCT', 'Producto', 'PRODUCT([2,3,4])'], ['SUMSQ', 'Suma de cuadrados', 'SUMSQ(2,3)'], ['MEDIAN', 'Mediana', 'MEDIAN([1,7,3])'],
  ['COUNT', 'Contar números', 'COUNT([1,2,3])'], ['COUNTA', 'Contar valores', 'COUNTA([1,2,3])'], ['STDEV.P', 'Desviación poblacional', 'STDEV.P([2,4,6])'], ['STDEV.S', 'Desviación muestral', 'STDEV.S([2,4,6])'],
  ['VAR.P', 'Varianza poblacional', 'VAR.P([2,4,6])'], ['VAR.S', 'Varianza muestral', 'VAR.S([2,4,6])'], ['GEOMEAN', 'Media geométrica', 'GEOMEAN([2,8])'], ['HARMEAN', 'Media armónica', 'HARMEAN([2,4])'],
];
export const FORMULA_FUNCTIONS = entries.map(([id, label, example]) => ({ id, label, example }));
