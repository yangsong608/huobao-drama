
    process.env.SQLITE_PATH = "C:\\Users\\Administrator\\AppData\\Local\\Temp\\huobao-crew-order-bSbRyb\\test.sqlite3";
    process.env.HUOBAO_TEST_CLOSE_HOOK = '1';
    const { normalizeShotOrder } = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/crew-plan-automation.ts");
    
    const shots = ['S01-01','S01-02','S01-03'];
    const result = normalizeShotOrder(['S01-02','S99-09','S01-01','S01-02','S01-03'], shots);
    console.log(JSON.stringify(result));
  
  