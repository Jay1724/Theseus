package za.example.bank.statements;

import java.util.Vector;
import za.example.bank.ledger.LedgerClient;

public class StatementService {
    private final LedgerClient ledger = new LedgerClient();

    public Vector<String> lines(String accountNo) {
        return ledger.entries(accountNo);
    }
}
