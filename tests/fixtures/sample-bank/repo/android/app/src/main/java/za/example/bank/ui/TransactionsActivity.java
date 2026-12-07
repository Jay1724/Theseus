package za.example.bank.ui;

import android.app.Activity;
import android.os.AsyncTask;
import android.os.Bundle;
import za.example.bank.data.TransactionsRepository;

public class TransactionsActivity extends Activity {
    private final TransactionsRepository repository = new TransactionsRepository();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_transactions);
    }
}
